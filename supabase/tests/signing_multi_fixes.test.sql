begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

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

-- Documents & Contracts, several signers in order: Task 85a fix round 1 (task-85a-review.md I1, M1-M5, M7), on the fixtures and helpers of
-- signing_signers.test.sql.
-- Fixtures (superuser; rolled back at the end), client A back-dated one day (EF10).
-- M = owner (Mia Owner, mia@example.com)   S = staff assigned to A   S2 = staff assigned to A   X = staff no longer assigned to A
-- A: Ann (email) with deal dA; Nob (no email). cA a contract of A uploaded by M, cS one uploaded by S (staff send their own fresh upload).
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{}'),
  ('66666666-6666-6666-6666-666666666666', 'sue@example.com', '{}'),
  ('77777777-7777-7777-7777-777777777777', 'xen@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('66666666-6666-6666-6666-666666666666', 'staff'), ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u);
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, v.l, v.e from clients c cross join (values ('Ann', 'Lee', 'ann@example.com'), ('Nob', null, null)) v (f, l, e);
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'dA' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.first_name = 'Ann';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', v.f, 'application/pdf', 100, 'stored', 'staff', v.u::uuid, c.id || '/' || gen_random_uuid() from clients c
  cross join (values ('contract-1.pdf', '11111111-1111-1111-1111-111111111111'), ('contract-2.pdf', '44444444-4444-4444-4444-444444444444')) v (f, u);
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts where first_name = 'Ann') as ann, (select id from contacts where first_name = 'Nob') as nob,
       (select id from opportunities) as da, (select id from vault_documents where file_name = 'contract-1.pdf') as ca,
       (select id from vault_documents where file_name = 'contract-2.pdf') as cs,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '66666666-6666-6666-6666-666666666666'::uuid as s2, '77777777-7777-7777-7777-777777777777'::uuid as x;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.tok(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
-- the signer at a position of a request
create function pg_temp.signer(p_request bigint, p_position int) returns bigint language sql as $$
  select id from public.signing_signers where request_id = p_request and position = p_position;
$$;
-- issue(request, n): the server's step after a send: the first signer's link becomes 'tok-<n>' (a definer, as in signing.test.sql)
create function pg_temp.issue(p_request bigint, p_n int) returns bigint language sql security definer as $$
  select public.signing_issue_token(s.client_id, s.id, (select x.email from public.signing_signers x where x.id = (s.id)), sha256(convert_to('tok-' || p_n, 'UTF8')), now() + interval '30 days')
  from public.signing_signers s where s.request_id = p_request and s.position = 1;
  select p_request;
$$;
-- send(n, signers, days): signing_create for Ann on dA with cA, reminders every 3 days, then the first link issued as 'tok-<n>'
-- (Nob has no deal; p_doc defaults to cA)
create function pg_temp.send(p_n int, p_signers jsonb, p_days int default 30, p_contact bigint default null, p_doc bigint default null) returns bigint language sql as $$
  select pg_temp.issue(public.signing_create((select a from fx), coalesce(p_contact, (select ann from fx)), case when p_contact is null then (select da from fx) end,
                                             'Service agreement', 'upload', coalesce(p_doc, (select ca from fx)), sha256('orig'::bytea), 2,
                                             now() + make_interval(days => p_days) + interval '1 minute', 3, true, p_signers), p_n);
$$;
-- a pending file begun for the signer (the sign route's step), PDF or PNG
create function pg_temp.begin_doc(p_signer bigint, p_mime text) returns bigint language sql as $$
  select id from public.signing_document_begin((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 1000, '\x01', 'v1', p_mime);
$$;
-- consent then sign as the signer link does (service role); p_next the next signer's token, p_png a drawn signature begun for it
create function pg_temp.sign(p_signer bigint, p_name text, p_next text default null, p_copy bigint default null, p_png bigint default null) returns void language sql as $$
  select public.signing_consent((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), 2, sha256('disclosure'::bytea), '203.0.113.9', 'Browser');
  select public.signing_complete((select a from fx), p_signer, (select x.token_hash from public.signing_signers x where x.id = (p_signer)), case when p_png is null then 'typed' else 'drawn' end, p_name, p_copy,
                                 case when p_copy is null then null else sha256('signed'::bytea) end, '203.0.113.9', 'Browser', date_trunc('second', now()),
                                 p_png, case when p_next is null then null else pg_temp.tok(p_next) end);
$$;
grant execute on function pg_temp.tok(text), pg_temp.signer(bigint, int), pg_temp.issue(bigint, int), pg_temp.send(int, jsonb, int, bigint, bigint),
  pg_temp.begin_doc(bigint, text), pg_temp.sign(bigint, text, text, bigint, bigint) to authenticated, service_role;

create temp table two as select
  '[{"position": 1, "role": "Client", "signer": "contact"},
    {"position": 2, "role": "Countersigner", "signer": {"user_id": "11111111-1111-1111-1111-111111111111"}}]'::jsonb as member,
  '[{"position": 1, "role": "Client", "signer": "contact"},
    {"position": 2, "role": "Partner", "signer": {"name": "Bo Partner", "email": "bo@example.com"}}]'::jsonb as outside;
grant select on two to authenticated, service_role;

-- ---------------------------------------------------------------- fix round 1 (task-85a-review.md)

-- I1: a team member is never signed for in person, however they were entered
select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.send(80, '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Boss", "signer": {"name": "Mia", "email": "MIA@example.com"}}]')$$,
  'SG011', null, 'a team member entered by name and email is refused at send: choose them as a team member');
create temp table f1 as select pg_temp.send(81, (select outside from two)) as id;
grant select on f1 to authenticated, service_role;
reset role;
update signing_signers set email = 'Sam@Example.com' where id = pg_temp.signer((select id from f1), 1); -- a contact whose address is a member's
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_in_person_start((select a from fx), pg_temp.signer((select id from f1), 1))$$, 'SG011', null,
  'in-person signing is refused for a team member entered by name and email');
reset role;
update signing_signers set email = 'ann@example.com' where id = pg_temp.signer((select id from f1), 1);
select pg_temp.as((select s from fx));

-- M1: only the host's own session gets the token, and a failed issue clears the session
select lives_ok($$select public.signing_in_person_start((select a from fx), pg_temp.signer((select id from f1), 1))$$, 'a member starts in-person signing');
reset role;
set local role service_role;
select throws_ok($$select public.signing_in_person_issue((select a from fx), pg_temp.signer((select id from f1), 1), pg_temp.tok('ip-f1'), (select m from fx))$$, '22023', null,
  'the token goes only to the member who started the session');
select public.signing_in_person_cancel((select a from fx), pg_temp.signer((select id from f1), 1), (select s from fx));
reset role;
select is((select (in_person_token_hash is null) || '|' || (in_person_expires_at is null) || '|' || (in_person_host is null) from signing_signers where id = pg_temp.signer((select id from f1), 1)),
  'true|true|true', 'a failed issue clears the session, so the signer''s own link works again');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_in_person_issue(bigint, bigint, bytea, uuid)', 'public.signing_in_person_cancel(bigint, bigint, uuid)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'the in-person issue and cancel are the service role''s only');

-- M2: a drawing signs only for the request it was begun for
select pg_temp.as((select m from fx));
create temp table f2 as select pg_temp.send(82, '[{"position": 1, "role": "Partner", "signer": {"name": "Bo Partner", "email": "bo@example.com"}}]', 30, (select nob from fx)) as id;
create temp table f3 as select pg_temp.send(83, (select outside from two)) as id;
grant select on f2, f3 to authenticated, service_role;
reset role;
set local role service_role;
create temp table png2 as select pg_temp.begin_doc(pg_temp.signer((select id from f2), 1), 'image/png') as id;
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from f3), 1), 'Ann Lee', 'next-f3', null, (select id from png2))$$, '22023', null,
  'a drawing begun for another request is refused');
reset role;

-- M3: each person signs once
select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.send(84, '[{"position": 1, "role": "A", "signer": {"user_id": "11111111-1111-1111-1111-111111111111"}}, {"position": 2, "role": "B", "signer": {"user_id": "11111111-1111-1111-1111-111111111111"}}]')$$,
  '22023', null, 'the same team member cannot sign twice');
select throws_ok($$select pg_temp.send(85, '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Partner", "signer": {"name": "Ann again", "email": "ANN@example.com"}}]')$$,
  '22023', null, 'the contact''s address cannot sign again under another name');
select throws_ok($$select pg_temp.send(86, '[{"position": 1, "role": "A", "signer": {"name": "Bo", "email": "bo@example.com"}}, {"position": 2, "role": "B", "signer": {"name": "Bo", "email": "Bo@Example.com"}}]')$$,
  '22023', null, 'the same address cannot sign twice');
reset role;

-- M4: a decline or a paper request records why on every signer it stops
set local role service_role;
select public.signing_decline((select a from fx), pg_temp.signer((select id from f3), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from f3), 1))), null, null, null);
reset role;
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer((select id from f3), 2)), 'voided',
  'a decline writes voided on each signer it stops');
select pg_temp.as((select m from fx));
create temp table f4 as select pg_temp.send(87, (select outside from two)) as id;
grant select on f4 to authenticated, service_role;
reset role;
set local role service_role;
select public.signing_paper_requested((select a from fx), pg_temp.signer((select id from f4), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from f4), 1))), null, null);
reset role;
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer((select id from f4), 2)), 'voided',
  '... and so does a paper request');
select pg_temp.as((select m from fx));
create temp table f5 as select pg_temp.send(88, (select outside from two)) as id;
grant select on f5 to authenticated, service_role;
select public.signing_void((select a from fx), (select id from f5), null);
reset role;
select is((select string_agg(s.position || ':' || (select count(*) from signing_events e where e.signer_id = s.id and e.kind = 'voided'), ',' order by s.position)
           from signing_signers s where s.request_id = (select id from f5)), '1:1,2:1', 'a void writes one voided event on each signer');

-- M5: a drawing is read for the signer link only
select throws_ok($$select * from public.signing_document_key((select a from fx), (select id from png2), (select m from fx))$$, 'SG002', null,
  'a member does not read a drawn signature through the contract key');
update vault_documents set status = 'stored' where id = (select id from png2);
update signing_signers set signature_document_id = (select id from png2) where id = pg_temp.signer((select id from f2), 1);
select is((select count(*) from public.signing_document_key((select a from fx), (select id from png2), null)), 1::bigint, '... the signer link does');

-- M7: no signed-copy or cancelled email for a client in Deleted
select pg_temp.as((select m from fx));
create temp table f6 as select pg_temp.send(89, '[{"position": 1, "role": "Partner", "signer": {"name": "Bo Partner", "email": "bo@example.com"}}]', 30, (select nob from fx)) as id;
grant select on f6 to authenticated, service_role;
reset role;
set local role service_role;
select pg_temp.sign(pg_temp.signer((select id from f6), 1), 'Bo Partner', null, pg_temp.begin_doc(pg_temp.signer((select id from f6), 1), 'application/pdf'));
reset role;
update clients set deleted_at = now(), deleted_from_status = status, status = 'archived' where id = (select a from fx);
select throws_ok($$select public.signing_message_begin((select a from fx), pg_temp.signer((select id from f5), 1), 'signing_cancelled', 'Cancelled', 'Hi')$$, 'SG005', null,
  'no cancelled email for a client in Deleted');
select throws_ok($$select public.signing_message_begin((select a from fx), pg_temp.signer((select id from f6), 1), 'signing_done', 'Signed', 'Hi')$$, 'SG005', null,
  '... nor a signed-copy email');

select * from finish();
rollback;

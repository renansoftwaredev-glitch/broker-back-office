begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(67);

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

-- Documents & Contracts, several signers in order (engine Task 85a, Ruling EN151): signers one at a time (positions 1 to 10), the next
-- link only after the one before signs, void (staff), decline and paper (the signer), in-person signing hosted by a member, reminders only
-- to the signer whose turn it is, and the emails of each turn.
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

-- ---------------------------------------------------------------- the functions

select is((select string_agg(p.proname || ':' || n, ',' order by p.proname)
           from (select p.proname, count(*) as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                 where s.nspname = 'public' and p.proname in ('signing_create', 'signing_complete', 'signing_document_begin', 'signing_message_finish')
                 group by p.proname) p),
  'signing_complete:1,signing_create:1,signing_document_begin:1,signing_message_finish:1', 'only one signing_create and one signing_complete exist');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_void(bigint, bigint, text)', 'public.signing_in_person_start(bigint, bigint)']) f, unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true], 'members void and start in-person signing; anon does not');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.signing_decline(bigint, bigint, bytea, text, text, text)', 'public.signing_in_person_issue(bigint, bigint, bytea, uuid)',
                     'public.signing_issue_copy_token(bigint, bigint, bytea)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true], 'decline and the server''s token steps are the service role''s only');

-- ---------------------------------------------------------------- sending to several signers

select pg_temp.as((select m from fx));
create temp table r1 as select pg_temp.send(1, (select member from two), 10) as id;
grant select on r1 to authenticated, service_role;
reset role;
select is((select string_agg(position || '|' || role || '|' || status || '|' || (token_hash is not null) || '|' || (expires_at is not null), ',' order by position)
           from signing_signers where request_id = (select id from r1)),
  '1|Client|sent|true|true,2|Countersigner|waiting|false|false', 'the first signer gets the link; the rest wait with no link');
select is((select name || '|' || email || '|' || user_id::text || '|' || (contact_id is null) from signing_signers where id = pg_temp.signer((select id from r1), 2)),
  'Mia Owner|mia@example.com|11111111-1111-1111-1111-111111111111|true', 'a member signer''s name and email come from their account');
select is((select contact_id from signing_signers where id = pg_temp.signer((select id from r1), 1)), (select ann from fx), 'the contact signer keeps its contact');
select is((select expires_in_days from signing_requests where id = (select id from r1)), 10, 'the request keeps the link length asked for');
select is((select count(*) from signing_events where signer_id = pg_temp.signer((select id from r1), 2)), 0::bigint, 'a waiting signer has no events yet');

select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.send(90, '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Boss", "signer": {"user_id": "77777777-7777-7777-7777-777777777777"}}]')$$,
  'SG012', null, 'a member who no longer reaches the client cannot be added (SG012)');
select throws_ok($$select pg_temp.send(91, '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 3, "role": "Partner", "signer": {"name": "Bo", "email": "bo@example.com"}}]')$$,
  '22023', null, 'positions run 1 to n with no gap');
select throws_ok($$select pg_temp.send(92, '[{"position": 1, "role": "Client", "signer": "contact"}, {"position": 2, "role": "Client 2", "signer": "contact"}]')$$,
  '22023', null, 'at most one signer is the contact');
select throws_ok($$select pg_temp.send(93, (select jsonb_agg(jsonb_build_object('position', n, 'role', 'Signer ' || n, 'signer', jsonb_build_object('name', 'P' || n, 'email', 'p' || n || '@example.com'))) from generate_series(1, 11) n))$$,
  '22023', null, 'at most 10 signers');
select throws_ok($$select pg_temp.send(94, '[{"position": 1, "role": "Partner", "signer": {"name": "Bo", "email": ""}}]')$$,
  'SG001', null, 'a signer with no email is refused (SG001)');
select throws_ok($$select pg_temp.send(95, '[{"position": 1, "role": "Client", "signer": "contact"}]', 30, (select nob from fx))$$,
  'SG001', null, '... and so is a contact signer with no email');
select lives_ok($$select pg_temp.send(96, '[{"position": 1, "role": "Partner", "signer": {"name": "Bo Partner", "email": "bo@example.com"}}]', 30, (select nob from fx))$$,
  'a contact without an email may be the subject when others sign');
reset role;

-- ---------------------------------------------------------------- signing in order

set local role service_role;
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from r1), 2), 'Mia Owner')$$, 'SG009', null, 'only the signer whose turn it is can sign (SG009)');
create temp table png1 as select pg_temp.begin_doc(pg_temp.signer((select id from r1), 1), 'image/png') as id;
reset role;
grant select on png1 to service_role;
select is((select class || '|' || source || '|' || mime || '|' || status from vault_documents where id = (select id from png1)), 'contract|signing|image/png|pending',
  'a drawn signature starts as a pending contract image');
set local role service_role;
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from r1), 1), 'Ann Lee', null, null, (select id from png1))$$, '22023', null,
  'a signer who is not last passes the next signer''s link');
select lives_ok($$select pg_temp.sign(pg_temp.signer((select id from r1), 1), 'Ann Lee', 'next-1', null, (select id from png1))$$, 'the first signer signs with a drawing');
reset role;
select is((select s.status || '|' || (s.token_hash = pg_temp.tok('next-1')) || '|' || r.status || '|'
                  || (select string_agg(kind, ',' order by id) from signing_events e where e.signer_id = s.id)
           from signing_signers s join signing_requests r on r.id = s.request_id where s.id = pg_temp.signer((select id from r1), 2)),
  'sent|true|partly_signed|link_sent', 'the next signer gets a link only after the one before signs');
select ok((select expires_at between now() + interval '9 days 23 hours' and now() + interval '10 days 1 hour' from signing_signers where id = pg_temp.signer((select id from r1), 2)),
  'the next link lives expires_in_days');
select is((select count(*) from private.automation_events where kind = 'document.signed'), 0::bigint, 'document.signed waits for the last signer');
select is((select count(*) from public.signing_document_key((select a from fx), (select id from png1), null)), 1::bigint,
  'a signer''s drawn signature is read as a document of the request (C3)');

set local role service_role;
create temp table copy1 as select pg_temp.begin_doc(pg_temp.signer((select id from r1), 2), 'application/pdf') as id;
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from r1), 2), 'Mia Owner')$$, '22023', null, 'the last signer stores the signed copy');
select lives_ok($$select pg_temp.sign(pg_temp.signer((select id from r1), 2), 'Mia Owner', null, (select id from copy1))$$, 'the member countersigns last');
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from r1), 2), 'Mia Owner', null, (select id from copy1))$$, 'SG005', null, '... once');
reset role;
select is((select count(*)::text || '|' || min(subject_type) from private.automation_events where kind = 'document.signed'), '1|opportunity',
  'document.signed fires once, after the last signer');
select is((select string_agg(s.position || ':' || s.signed_name || ':' || s.method || ':' || (s.signed_at is not null) || ':' || coalesce((d.mime || '/' || d.status), '-'), ',' order by s.position)
           from signing_signers s left join vault_documents d on d.id = s.signature_document_id where s.request_id = (select id from r1)),
  '1:Ann Lee:drawn:true:image/png/stored,2:Mia Owner:typed:true:-', 'each signer''s name, method, time and drawn signature are kept');
select is((select count(*) from signing_signers where request_id = (select id from r1) and expires_at between now() + interval '89 days 23 hours' and now() + interval '90 days 1 hour'),
  2::bigint, 'after the last signer every link turns to copy mode for 90 days');
select is((select status || '|' || (signed_document_id = (select id from copy1)) from signing_requests where id = (select id from r1)), 'signed|true', 'the request is signed');

-- ---------------------------------------------------------------- void (staff)

select pg_temp.as((select s from fx));
create temp table r2 as select pg_temp.send(2, (select outside from two), 30, null, (select cs from fx)) as id;
grant select on r2 to authenticated, service_role;
select pg_temp.as((select s2 from fx));
select throws_ok($$select public.signing_void((select a from fx), (select id from r2), 'No')$$, 'CR007', null, 'staff who did not send cannot void (CR007)');
select pg_temp.as((select s from fx));
select lives_ok($$select public.signing_void((select a from fx), (select id from r2), 'Wrong price, SSN 123-45-6789 at https://x.example/s/' || repeat('a', 43))$$, 'the sender can');
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_void((select a from fx), (select id from r1), 'Too late')$$, 'SG005', null, 'a signed request cannot be voided (SG005)');
reset role;
select is((select r.status || '|' || string_agg(s.status || ':' || (s.token_hash is null), ',' order by s.position) from signing_requests r join signing_signers s on s.request_id = r.id
           where r.id = (select id from r2) group by r.status),
  'voided|voided:true,voided:true', 'voiding kills every link');
set local role service_role;
select throws_ok($$select pg_temp.sign(pg_temp.signer((select id from r2), 1), 'Ann Lee', 'next-2')$$, 'SG005', null, '... and refuses later signing (SG005)');
reset role;
select is((select voided_reason from signing_requests where id = (select id from r2)), 'Wrong price, SSN [number removed] at [signing link]', 'a void reason is masked');
select is((select string_agg(distinct kind, ',') from signing_events where signer_id in (pg_temp.signer((select id from r2), 1), pg_temp.signer((select id from r2), 2)) and kind <> 'sent'),
  'voided', 'every signer''s history says it was voided');

-- the cancelled email goes to a signer who had a link, never to one who waited
select is((select public.signing_message_begin((select a from fx), pg_temp.signer((select id from r2), 1), 'signing_cancelled', 'Cancelled', 'Hi') ->> 'go'), 'true',
  'a signer who had a link is told it was cancelled');
select throws_ok($$select public.signing_message_begin((select a from fx), pg_temp.signer((select id from r2), 2), 'signing_cancelled', 'Cancelled', 'Hi')$$, 'SG005', null,
  '... one who never had a link is not');

-- ---------------------------------------------------------------- decline and paper (the signer)

select pg_temp.as((select m from fx));
create temp table r3 as select pg_temp.send(3, (select outside from two)) as id;
create temp table r4 as select pg_temp.send(4, (select outside from two)) as id;
grant select on r3, r4 to authenticated, service_role;
reset role;
set local role service_role;
select throws_ok($$select public.signing_decline((select a from fx), pg_temp.signer((select id from r3), 2), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r3), 2))), null, null, null)$$, 'SG009', null,
  'only the signer whose turn it is can decline');
select public.signing_decline((select a from fx), pg_temp.signer((select id from r3), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r3), 1))), 'Not my deal: ssn 123-45-6789', '203.0.113.9', 'Browser');
select throws_ok($$select public.signing_decline((select a from fx), pg_temp.signer((select id from r3), 1), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r3), 1))), null, null, null)$$, 'SG005', null, '... once');
reset role;
select is((select r.status || '|' || string_agg(s.status || ':' || (s.token_hash is null), ',' order by s.position) || '|'
                  || (select count(*) from private.automation_events e where e.kind = 'document.declined')
                  || '|' || (select count(*) from notifications n where n.engine_key = 'signing:' || r.id || ':declined')
           from signing_requests r join signing_signers s on s.request_id = r.id where r.id = (select id from r3) group by r.id, r.status),
  'declined|declined:true,voided:true|1|1', 'a decline ends the request for everyone, emits document.declined once and tells the sender');
select is((select declined_reason from signing_signers where id = pg_temp.signer((select id from r3), 1)), 'Not my deal: ssn [number removed]', 'a decline reason is masked');

set local role service_role;
select pg_temp.sign(pg_temp.signer((select id from r4), 1), 'Ann Lee', 'next-4');
select public.signing_paper_requested((select a from fx), pg_temp.signer((select id from r4), 2), (select x.token_hash from public.signing_signers x where x.id = (pg_temp.signer((select id from r4), 2))), null, null);
reset role;
select is((select r.status || '|' || string_agg(s.status || ':' || (s.token_hash is null), ',' order by s.position)
           from signing_requests r join signing_signers s on s.request_id = r.id where r.id = (select id from r4) group by r.status),
  'paper_requested|signed:true,paper_requested:true', 'a paper request ends the request for everyone, an earlier signer''s link too');

-- ---------------------------------------------------------------- in person

select pg_temp.as((select m from fx));
create temp table r5 as select pg_temp.send(5, (select member from two)) as id;
grant select on r5 to authenticated, service_role;
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_in_person_start((select a from fx), pg_temp.signer((select id from r5), 2))$$, 'SG009', null,
  'in-person signing is for the signer whose turn it is');
select ok((select q.until between now() + interval '14 minutes' and now() + interval '15 minutes'
           from (select public.signing_in_person_start((select a from fx), pg_temp.signer((select id from r5), 1)) as until) q),
  'an in-person link lasts 15 minutes');
select throws_ok($$select public.signing_in_person_issue((select a from fx), pg_temp.signer((select id from r5), 1), pg_temp.tok('ip-5'), (select s from fx))$$, '42501', null,
  'the host never chooses the in-person token');
reset role;
select is((select (in_person_host = (select s from fx)) || '|' || (in_person_token_hash is not null) from signing_signers where id = pg_temp.signer((select id from r5), 1)),
  'true|true', 'the host is recorded, with a hash nobody holds until the server issues one');
set local role service_role;
select public.signing_in_person_issue((select a from fx), pg_temp.signer((select id from r5), 1), pg_temp.tok('ip-5'), (select s from fx));
select pg_temp.sign(pg_temp.signer((select id from r5), 1), 'Ann Lee', 'next-5');
reset role;
select is((select string_agg(kind || ':' || coalesce(detail ->> 'in_person', '-') || ':' || coalesce((detail ->> 'host') = (select s::text from fx), false), ',' order by id)
           from signing_events where signer_id = pg_temp.signer((select id from r5), 1) and kind in ('in_person_started', 'consented', 'signed')),
  'in_person_started:true:true,consented:true:true,signed:true:true', 'an in-person signing records the host on each event');
select is((select (in_person_token_hash is null) || '|' || (in_person_expires_at is null) from signing_signers where id = pg_temp.signer((select id from r5), 1)),
  'true|true', 'an in-person link is one use');
select pg_temp.as((select s from fx));
select throws_ok($$select public.signing_in_person_start((select a from fx), pg_temp.signer((select id from r5), 2))$$, 'SG011', null,
  'in-person signing is refused for a member signer (SG011)');
reset role;
set local role service_role;
select throws_ok($$select public.signing_in_person_issue((select a from fx), pg_temp.signer((select id from r5), 2), pg_temp.tok('ip-x'), (select s from fx))$$, '22023', null,
  'no in-person token without a started session');
reset role;

-- ---------------------------------------------------------------- reminders and emails of each turn

select pg_temp.as((select m from fx));
create temp table r6 as select pg_temp.send(6, (select outside from two)) as id;
grant select on r6 to authenticated, service_role;
reset role;
set local role service_role;
select pg_temp.sign(pg_temp.signer((select id from r6), 1), 'Ann Lee', 'next-6');
reset role;
create temp table turn6 as select public.signing_message_begin((select a from fx), pg_temp.signer((select id from r6), 2), 'signing_turn', 'Your turn', 'Hi') as r;
select is((select (r ->> 'go') || '|' || (r ->> 'to') || '|' || (select coalesce(contact_id::text, 'none') from messages where id = (r ->> 'message_id')::bigint) from turn6),
  'true|bo@example.com|none', 'the next signer''s turn email goes to their own address, not through the contact''s gate');
select public.signing_message_finish((select a from fx), (select (r ->> 'message_id')::bigint from turn6), 'prov-6', null);
update signing_events set at = now() - interval '4 days' where signer_id = pg_temp.signer((select id from r6), 2);
select is((select array_agg(signer_id order by signer_id) from public.signing_due_reminders(100) where signer_id in (select id from signing_signers where request_id = (select id from r6))),
  array[pg_temp.signer((select id from r6), 2)], 'reminders go only to the signer whose turn it is');
select throws_ok($$select public.signing_message_begin((select a from fx), pg_temp.signer((select id from r6), 1), 'signing_done', 'Signed', 'Hi')$$, 'SG005', null,
  'the signed copy goes to no one before everyone has signed');
select throws_ok($$select public.signing_issue_copy_token((select a from fx), pg_temp.signer((select id from r6), 1), pg_temp.tok('copy-6'))$$, 'SG005', null,
  '... nor a link to it');
select lives_ok($$select public.signing_issue_copy_token((select a from fx), pg_temp.signer((select id from r1), 1), pg_temp.tok('copy-1'))$$,
  'once all have signed, the server gives an earlier signer a fresh link to the copy');
select is((select (token_hash = pg_temp.tok('copy-1')) || '|' || (public.signing_message_begin((select a from fx), id, 'signing_done', 'Signed', 'Hi') ->> 'go')
           from signing_signers where id = pg_temp.signer((select id from r1), 1)), 'true|true', '... and the signed copy email');

-- carries from the Task 84b re-review: B1 (a held request email is still tried in the link's last day), a permanent refusal is a block,
-- and after a Send again whose email was held, the tick sends the request email, not a reminder
select pg_temp.as((select m from fx));
create temp table r7 as select pg_temp.send(7, null) as id;
create temp table r8 as select pg_temp.send(8, null) as id;
grant select on r7, r8 to authenticated, service_role;
reset role;
select is((select role is null and contact_id = (select ann from fx) from signing_signers where request_id = (select id from r7)), true, 'with no signers given, the contact signs alone');
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', current_date - 1, current_date + 1 from fx;
select public.signing_message_begin((select a from fx), pg_temp.signer((select id from r7), 1), 'signing_request', 'Please sign', 'Hi');
delete from client_closed_days;
update signing_signers set expires_at = now() + interval '12 hours' where id = pg_temp.signer((select id from r7), 1);
select ok(exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer((select id from r7), 1)), 'a held request email is tried again in the link''s last day (B1)');

select public.signing_message_finish((select a from fx),
  (select (public.signing_message_begin((select a from fx), pg_temp.signer((select id from r8), 1), 'signing_request', 'Please sign', 'Hi') ->> 'message_id'))::bigint, null, 'RESEND_HTTP_422', true);
select ok(not exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer((select id from r8), 1)), 'a permanent refusal is a block, never tried again');
select public.signing_message_finish((select a from fx),
  (select (public.signing_message_begin((select a from fx), pg_temp.signer((select id from r8), 1), 'signing_request', 'Please sign', 'Hi') ->> 'message_id'))::bigint, null, 'RESEND_HTTP_429', false);
select ok(exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer((select id from r8), 1)), 'a passing refusal is a hold, tried again');

select public.signing_message_finish((select a from fx),
  (select (public.signing_message_begin((select a from fx), pg_temp.signer((select id from r7), 1), 'signing_request', 'Please sign', 'Hi') ->> 'message_id'))::bigint, 'prov-7', null);
update signing_events set at = now() - interval '5 days' where signer_id = pg_temp.signer((select id from r7), 1);
select pg_temp.as((select m from fx));
select public.signing_renew((select a from fx), (select id from r7), now() + interval '30 days');
reset role;
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', current_date - 1, current_date + 1 from fx;
select public.signing_message_begin((select a from fx), pg_temp.signer((select id from r7), 1), 'signing_request', 'Please sign', 'Hi');
delete from client_closed_days;
update signing_signers set last_reminded_at = null, reminders_sent = 0 where id = pg_temp.signer((select id from r7), 1);
select ok(exists (select 1 from public.signing_due_reminders(100) where signer_id = pg_temp.signer((select id from r7), 1))
          and (select reminders_sent = 0 from signing_signers where id = pg_temp.signer((select id from r7), 1)),
  'after a Send again whose email was held, the request email is due again, not a reminder');
select is((select count(*) from public.signing_email_states((select a from fx), array[(select id from r1), (select id from r6)])), 2::bigint,
  'the email outcome is read once per request, for the signer whose turn it is');

-- ---------------------------------------------------------------- the rest

select lives_ok($$insert into signing_events (client_id, signer_id, kind) select (select a from fx), pg_temp.signer((select id from r1), 1), k
                  from unnest(array['link_sent', 'fields_filled', 'declined', 'voided', 'in_person_started']) k$$, 'the new event kinds insert');
select is((select count(*) from audit_log where action in ('signing.voided', 'signing.declined', 'signing.in_person_started')
           and coalesce(before::text, '') || coalesce(after::text, '') ~* '(ann|lee|example|price|my deal|ssn|removed)'), 0::bigint, 'the new audit rows hold ids only');
select is((select string_agg(distinct action, ',' order by action) from audit_log where action in ('signing.voided', 'signing.declined', 'signing.in_person_started')),
  'signing.declined,signing.in_person_started,signing.voided', 'void, decline and in-person signing are audited');

select * from finish();
rollback;
